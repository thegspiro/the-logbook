/**
 * App review B21 pass 8 (ORU2-52): going from one member's edit page to
 * another's (search, back/forward) keeps the page mounted. The member just
 * left must not answer late into the form of the member now shown: Save
 * writes that form to the member in the address bar.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetUserWithRoles = vi.fn();
const mockUpdateUserProfile = vi.fn();
let routeUserId = 'u1';

vi.mock('../services/api', () => ({
  userService: {
    getUserConsents: () => Promise.resolve([]),
    getUserWithRoles: (...args: unknown[]) => mockGetUserWithRoles(...args) as unknown,
    updateUserProfile: (...args: unknown[]) => mockUpdateUserProfile(...args) as unknown,
    changeMembershipType: vi.fn(),
    setComplianceExemption: vi.fn(),
  },
  memberStatusService: {
    getTierNames: () => Promise.resolve([]),
  },
  locationsService: {
    getLocations: () => Promise.resolve([]),
  },
}));

// The parts of the record that save on their own have their own tests.
vi.mock('../components/member-profile/ClearanceSection', () => ({ ClearanceSection: () => null }));
vi.mock('../components/member-profile/ServiceHistorySection', () => ({ ServiceHistorySection: () => null }));
vi.mock('../components/member-profile/SupervisorSection', () => ({ SupervisorSection: () => null }));
vi.mock('../components/member-profile/QualificationsSection', () => ({ QualificationsSection: () => null }));
vi.mock('../components/member-profile/MemberStatusControls', () => ({ MemberStatusControls: () => null }));
vi.mock('../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ isLoading: false, isModuleOn: () => true, enabledModules: null }),
}));
vi.mock('../hooks/useConnectedIntegrations', () => ({
  useConnectedIntegrations: () => ({ isConnected: () => false, loading: false }),
}));

vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return { ...actual, useParams: () => ({ userId: routeUserId }) };
});

vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({ rankOptions: [], ranks: [], loading: false, refetch: vi.fn(), formatRank: (r: string) => r }),
}));

import { renderWithRouter } from '../test/utils';
import { MemberAdminEditPage } from './MemberAdminEditPage';

const member = (id: string, first: string, last: string) => ({
  id,
  username: first.toLowerCase(),
  status: 'active',
  email: `${first.toLowerCase()}@dept.test`,
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  roles: [],
  rank: '',
  station: '',
  platoon: '',
  membership_number: '',
  membership_type: 'active',
  member_class: 'operational',
  member_status: 'regular',
  emergency_contacts: [],
});

describe('MemberAdminEditPage moving from one member to another', () => {
  beforeEach(() => {
    routeUserId = 'u1';
    mockGetUserWithRoles.mockReset();
    mockUpdateUserProfile.mockReset();
  });

  it('keeps the form of the member now shown when the previous member answers late', async () => {
    let answerDana: (value: unknown) => void = () => undefined;
    mockGetUserWithRoles.mockImplementation((id: string) =>
      id === 'u2'
        ? Promise.resolve(member('u2', 'Rita', 'Roe'))
        : new Promise((resolve) => {
            answerDana = resolve;
          })
    );
    const { rerender } = renderWithRouter(<MemberAdminEditPage />);
    await waitFor(() => expect(mockGetUserWithRoles).toHaveBeenCalledWith('u1'));

    routeUserId = 'u2';
    rerender(<MemberAdminEditPage />);
    await screen.findByDisplayValue('Rita');

    answerDana(member('u1', 'Dana', 'Reyes'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByDisplayValue('Rita')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Dana')).not.toBeInTheDocument();
  });

  it('does not fill the next member in with a save that finishes late', async () => {
    const user = userEvent.setup();
    let finishSave: (value: unknown) => void = () => undefined;
    mockUpdateUserProfile.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        })
    );
    mockGetUserWithRoles.mockImplementation((id: string) =>
      Promise.resolve(id === 'u2' ? member('u2', 'Rita', 'Roe') : member('u1', 'Dana', 'Reyes'))
    );
    const { rerender } = renderWithRouter(<MemberAdminEditPage />);
    await screen.findByDisplayValue('Dana');
    await user.type(screen.getByRole('textbox', { name: /middle name/i }), 'Jo');
    await user.click(screen.getByRole('button', { name: /save/i }));

    routeUserId = 'u2';
    rerender(<MemberAdminEditPage />);
    await screen.findByDisplayValue('Rita');
    finishSave({});
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByDisplayValue('Rita')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Dana')).not.toBeInTheDocument();
  });
});
