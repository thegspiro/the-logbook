/**
 * The proxy authorization form asked for the absent member's and the proxy
 * holder's user IDs, which no screen shows a secretary. Both are now chosen
 * by name from the roster, as the voter-override form chooses its member, and
 * the request still carries the ids.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const mockGetProxyAuthorizations = vi.fn();
const mockAddProxyAuthorization = vi.fn();
const mockGetUsers = vi.fn();
vi.mock('../services/api', () => ({
  electionService: {
    getProxyAuthorizations: (...args: unknown[]) => mockGetProxyAuthorizations(...args) as unknown,
    addProxyAuthorization: (...args: unknown[]) => mockAddProxyAuthorization(...args) as unknown,
    revokeProxyAuthorization: vi.fn(),
  },
  userService: {
    getUsers: (...args: unknown[]) => mockGetUsers(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { ProxyVotingManagement } from './ProxyVotingManagement';

const member = (id: string, first: string, last: string, status = 'active') => ({
  id,
  username: `${first}.${last}`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  status,
});

describe('ProxyVotingManagement — members chosen by name', () => {
  beforeEach(() => {
    mockGetProxyAuthorizations.mockReset();
    mockGetProxyAuthorizations.mockResolvedValue({
      authorizations: [],
      proxy_voting_enabled: true,
      anonymous_voting: false,
    });
    mockAddProxyAuthorization.mockReset();
    mockAddProxyAuthorization.mockResolvedValue({
      id: 'a1',
      delegating_user_id: 'u-jordan',
      delegating_user_name: 'Jordan Lee',
      proxy_user_id: 'u-priya',
      proxy_user_name: 'Priya Natarajan',
      proxy_type: 'single_election',
      reason: 'Out of town for work',
      authorized_by: 'sec',
      authorized_at: '2026-12-12T12:00:00Z',
    });
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue([
      member('u-jordan', 'Jordan', 'Lee'),
      member('u-priya', 'Priya', 'Natarajan', 'probationary'),
      member('u-gone', 'Former', 'Member', 'inactive'),
    ]);
  });

  it('lists current members by name and sends their ids', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ProxyVotingManagement electionId="el1" canManage />);
    await user.click(await screen.findByRole('button', { name: '+ Add Authorization' }));

    const absent = screen.getByRole('combobox', { name: 'Delegating Member (Absent) *' });
    await within(absent).findByRole('option', { name: 'Jordan Lee' });
    expect(within(absent).queryByRole('option', { name: 'Former Member' })).not.toBeInTheDocument();
    await user.selectOptions(absent, 'u-jordan');

    const proxy = screen.getByRole('combobox', { name: 'Proxy Member (Voting on behalf) *' });
    expect(within(proxy).queryByRole('option', { name: 'Jordan Lee' })).not.toBeInTheDocument();
    await user.selectOptions(proxy, 'u-priya');

    await user.type(screen.getByRole('textbox', { name: 'Reason *' }), 'Out of town for work');
    await user.click(screen.getByRole('button', { name: 'Add Authorization' }));

    expect(mockAddProxyAuthorization).toHaveBeenCalledWith('el1', {
      delegating_user_id: 'u-jordan',
      proxy_user_id: 'u-priya',
      proxy_type: 'single_election',
      reason: 'Out of town for work',
    });
  });
});
