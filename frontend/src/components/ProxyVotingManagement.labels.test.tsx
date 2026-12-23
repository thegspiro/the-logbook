/**
 * App review (elections, MED): none of the proxy authorization form's four
 * labels was tied to its control, so a screen reader announced four unnamed
 * fields and a tap on a label focused nothing. Each control is now named by
 * its label.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const mockGetProxyAuthorizations = vi.fn();
vi.mock('../services/api', () => ({
  electionService: {
    getProxyAuthorizations: (...args: unknown[]) => mockGetProxyAuthorizations(...args) as unknown,
    addProxyAuthorization: vi.fn(),
    revokeProxyAuthorization: vi.fn(),
    getEligibilityRoster: vi.fn(() =>
      Promise.resolve({
        roster: [
          { user_id: 'u-absent', full_name: 'Absent Member', email: 'absent@example.org' },
          { user_id: 'u-proxy', full_name: 'Proxy Holder', email: 'proxy@example.org' },
        ],
      })
    ),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { ProxyVotingManagement } from './ProxyVotingManagement';

describe('ProxyVotingManagement — form labels', () => {
  beforeEach(() => {
    mockGetProxyAuthorizations.mockReset();
    mockGetProxyAuthorizations.mockResolvedValue({
      authorizations: [],
      proxy_voting_enabled: true,
      anonymous_voting: false,
    });
  });

  it('names every control by its label', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ProxyVotingManagement electionId="el1" canManage />);
    await user.click(await screen.findByRole('button', { name: '+ Add Authorization' }));

    expect(screen.getByRole('combobox', { name: 'Delegating Member (Absent) *' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Proxy Member (Voting on behalf) *' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Type *' })).toHaveValue('single_election');
    expect(screen.getByRole('textbox', { name: 'Reason *' })).toHaveAttribute('rows', '2');
  });

  it('focuses the field when its label is clicked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ProxyVotingManagement electionId="el1" canManage />);
    await user.click(await screen.findByRole('button', { name: '+ Add Authorization' }));

    await user.click(screen.getByText('Reason *'));
    expect(screen.getByPlaceholderText(/Reason for proxy authorization/)).toHaveFocus();
  });

  // Nothing carries an authorization to a later election, so "Ongoing"
  // promised something the server does not do.
  it('says a standing proxy covers this election only', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ProxyVotingManagement electionId="el1" canManage />);
    await user.click(await screen.findByRole('button', { name: '+ Add Authorization' }));

    expect(screen.queryByRole('option', { name: /Ongoing/ })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Standing Proxy' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Type *' })).toHaveAccessibleDescription(/this election only/);
  });
});
