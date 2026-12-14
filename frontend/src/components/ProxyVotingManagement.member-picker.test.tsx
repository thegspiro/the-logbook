/**
 * The proxy authorization form asked for the absent member's and the proxy
 * holder's user IDs, which no screen shows a secretary. Both are now chosen
 * by name, and the request still carries the ids.
 *
 * The names come from the election's eligibility roster, which needs the
 * same elections.manage the authorization does; the member directory needs
 * a separate roster grant an election secretary may not hold. Two members
 * who share a name are told apart, so neither can be authorized in the
 * other's place.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const mockGetProxyAuthorizations = vi.fn();
const mockAddProxyAuthorization = vi.fn();
const mockGetEligibilityRoster = vi.fn();
vi.mock('../services/api', () => ({
  electionService: {
    getProxyAuthorizations: (...args: unknown[]) => mockGetProxyAuthorizations(...args) as unknown,
    addProxyAuthorization: (...args: unknown[]) => mockAddProxyAuthorization(...args) as unknown,
    revokeProxyAuthorization: vi.fn(),
    getEligibilityRoster: (...args: unknown[]) => mockGetEligibilityRoster(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { ProxyVotingManagement } from './ProxyVotingManagement';

const row = (user_id: string, full_name: string, email: string) => ({ user_id, full_name, email });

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
    mockGetEligibilityRoster.mockReset();
    mockGetEligibilityRoster.mockResolvedValue({
      roster: [
        row('u-jordan', 'Jordan Lee', 'jordan.lee@example.org'),
        row('u-priya', 'Priya Natarajan', 'priya@example.org'),
        row('u-jordan-2', 'Jordan Lee', 'jlee2@example.org'),
      ],
    });
  });

  it('lists the election roster by name and sends their ids', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ProxyVotingManagement electionId="el1" canManage />);
    await user.click(await screen.findByRole('button', { name: '+ Add Authorization' }));

    const absent = screen.getByRole('combobox', { name: 'Delegating Member (Absent) *' });
    await within(absent).findByRole('option', { name: 'Priya Natarajan' });
    expect(mockGetEligibilityRoster).toHaveBeenCalledWith('el1');
    await user.selectOptions(absent, 'u-jordan');

    const proxy = screen.getByRole('combobox', { name: 'Proxy Member (Voting on behalf) *' });
    expect(within(proxy).queryByRole('option', { name: /jordan\.lee@example\.org/ })).not.toBeInTheDocument();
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

  it('tells apart two members who share a name', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ProxyVotingManagement electionId="el1" canManage />);
    await user.click(await screen.findByRole('button', { name: '+ Add Authorization' }));

    const absent = screen.getByRole('combobox', { name: 'Delegating Member (Absent) *' });
    expect(await within(absent).findByRole('option', { name: 'Jordan Lee (jordan.lee@example.org)' })).toHaveValue(
      'u-jordan'
    );
    expect(within(absent).getByRole('option', { name: 'Jordan Lee (jlee2@example.org)' })).toHaveValue('u-jordan-2');
    expect(within(absent).getByRole('option', { name: 'Priya Natarajan' })).toHaveValue('u-priya');
  });

  it('counts names that differ only in spacing as the same name', async () => {
    // An option label collapses runs of whitespace, so "Mary  Ann Lee" shows
    // as "Mary Ann Lee" and the two need their emails to be told apart.
    mockGetEligibilityRoster.mockResolvedValue({
      roster: [
        row('u-mary', 'Mary Ann Lee', 'mary.lee@example.org'),
        row('u-mary-2', 'Mary  Ann Lee', 'mal@example.org'),
      ],
    });
    const user = userEvent.setup();
    renderWithRouter(<ProxyVotingManagement electionId="el1" canManage />);
    await user.click(await screen.findByRole('button', { name: '+ Add Authorization' }));

    const absent = screen.getByRole('combobox', { name: 'Delegating Member (Absent) *' });
    expect(await within(absent).findByRole('option', { name: 'Mary Ann Lee (mary.lee@example.org)' })).toHaveValue(
      'u-mary'
    );
    expect(within(absent).getByRole('option', { name: 'Mary Ann Lee (mal@example.org)' })).toHaveValue('u-mary-2');
  });
});
