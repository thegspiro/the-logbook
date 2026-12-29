/**
 * The member admin edit page under the owner's single-save rule (2026-11-05):
 * a value the record refuses is flagged on its field and left out, and the
 * rest of the save goes through.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetUserWithRoles = vi.fn();
const mockUpdateUserProfile = vi.fn();
const mockNavigate = vi.fn();

vi.mock('../services/api', () => ({
  userService: {
    getUserConsents: () => Promise.resolve([]),
    getUserWithRoles: (...args: unknown[]) => mockGetUserWithRoles(...args) as unknown,
    updateUserProfile: (...args: unknown[]) => mockUpdateUserProfile(...args) as unknown,
    setComplianceExemption: vi.fn(),
  },
  memberStatusService: { getTierNames: vi.fn().mockResolvedValue([]) },
  locationsService: { getLocations: vi.fn().mockResolvedValue([]) },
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
  return { ...actual, useParams: () => ({ userId: 'u1' }), useNavigate: () => mockNavigate };
});

vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({
    rankOptions: [{ value: 'captain', label: 'Captain' }],
    ranks: [],
    loading: false,
    refetch: vi.fn(),
    formatRank: (r: string) => r,
  }),
}));

import { renderWithRouter } from '../test/utils';
import { MemberAdminEditPage } from './MemberAdminEditPage';

const member = {
  id: 'u1',
  username: 'dreyes',
  status: 'active',
  email: 'dreyes@dept.test',
  first_name: 'Dana',
  middle_name: 'Lee',
  last_name: 'Reyes',
  roles: [],
  rank: '',
  phone: '703-555-0101',
  member_class: 'operational',
  member_status: 'regular',
  emergency_contacts: [{ name: 'Pat Reyes', relationship: 'Spouse', phone: '555-0100', email: '', is_primary: true }],
};

const openTab = (name: string) => userEvent.click(screen.getByRole('tab', { name }));
/** Opens the page on its first tab, whatever the previous test left in the address bar. */
const renderPage = async (tab?: string) => {
  window.history.replaceState({}, '', '/');
  renderWithRouter(<MemberAdminEditPage />);
  await screen.findByDisplayValue('Dana');
  if (tab) await openTab(tab);
};

describe('MemberAdminEditPage › refusals on their fields', () => {
  beforeEach(() => {
    mockGetUserWithRoles.mockReset();
    mockGetUserWithRoles.mockResolvedValue(member);
    mockUpdateUserProfile.mockReset();
    mockUpdateUserProfile.mockResolvedValue({});
    mockNavigate.mockReset();
  });

  it('flags a refused phone, keeps what was typed and saves the rest', async () => {
    mockUpdateUserProfile.mockRejectedValueOnce({
      response: {
        status: 422,
        data: { detail: [{ field: 'phone', message: 'String should have at most 20 characters' }] },
      },
    });
    const user = userEvent.setup();
    await renderPage();

    const middle = screen.getByLabelText(/^Middle Name/);
    await user.clear(middle);
    await user.type(middle, 'Quinn');
    const phone = screen.getByLabelText(/^Phone/, { selector: '#member-phone' });
    await user.clear(phone);
    // The field's maxLength (20) stops a 21st character, as a browser does, so
    // this types the most it accepts; the refusal is the mocked server's.
    await user.type(phone, '703-555-0101 ext 440');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalledTimes(2));
    const retry = mockUpdateUserProfile.mock.calls[1]?.[1] as Record<string, unknown>;
    expect(retry).toHaveProperty('middle_name', 'Quinn');
    expect(retry).not.toHaveProperty('phone');
    await waitFor(() =>
      expect(screen.getByLabelText(/^Phone/, { selector: '#member-phone' })).toHaveAccessibleDescription(
        'Phone is too long — keep it to 20 characters.'
      )
    );
    expect(screen.getByLabelText(/^Phone/, { selector: '#member-phone' })).toHaveValue('703-555-0101 ext 440');
    expect(screen.getByRole('alert')).toHaveTextContent('Phone was not saved.');
  });

  it('flags a refused membership status and saves the rest', async () => {
    mockUpdateUserProfile.mockRejectedValueOnce({
      response: {
        status: 422,
        data: {
          detail: [{ field: 'member_status', message: 'You cannot move yourself to a tier that pays no dues.' }],
        },
      },
    });
    const user = userEvent.setup();
    await renderPage();

    await user.type(screen.getByLabelText(/^Middle Name/), 'x');
    await openTab('Membership');
    await user.selectOptions(screen.getByLabelText('Membership status'), 'life');
    await openTab('Contact');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenLastCalledWith('u1', { middle_name: 'Leex' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Membership status')).toHaveAccessibleDescription(/tier that pays no dues/)
    );
    expect(screen.getByLabelText('Membership status')).toHaveValue('life');
    // The tab opens through the router, which can land after the message shows.
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /^Membership/ })).toHaveAttribute('aria-selected', 'true')
    );
    await waitFor(() => expect(screen.getByLabelText('Membership status')).toHaveFocus());
    expect(screen.getByRole('alert')).toHaveTextContent('Membership status was not saved.');
    expect(screen.getByText('The rest of the member information was saved.')).toBeInTheDocument();
  });

  // Operational and social members may both hold a rank, so the edit does not
  // depend on the class that was refused.
  it('saves a rank changed beside a refused class and status', async () => {
    mockUpdateUserProfile.mockRejectedValueOnce({
      response: {
        status: 422,
        data: {
          detail: [{ field: 'member_status', message: 'You cannot move yourself to a tier that pays no dues.' }],
        },
      },
    });
    const user = userEvent.setup();
    await renderPage('Membership');

    await user.selectOptions(screen.getByLabelText('Member class'), 'social');
    await user.selectOptions(screen.getByLabelText('Membership status'), 'life');
    await user.selectOptions(screen.getByLabelText(/^Rank/), 'captain');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenLastCalledWith('u1', { rank: 'captain' }));
  });

  // The server checks the hire date before the phone, so the two refusals
  // arrive in two answers.
  it('flags fields refused one answer after another and still saves the rest', async () => {
    const refusal = (field: string, message: string) => ({
      response: { status: 422, data: { detail: [{ field, message }] } },
    });
    mockUpdateUserProfile
      .mockRejectedValueOnce(refusal('hire_date', 'The hire date cannot be in the future.'))
      .mockRejectedValueOnce(refusal('phone', 'Enter a 10-digit phone number.'));
    const user = userEvent.setup();
    await renderPage();

    await user.type(screen.getByLabelText(/^Middle Name/), 'x');
    await user.type(screen.getByLabelText(/^Hire Date/), '2099-01-01');
    const phone = screen.getByLabelText(/^Phone/, { selector: '#member-phone' });
    await user.clear(phone);
    await user.type(phone, '703-555-010');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenLastCalledWith('u1', { middle_name: 'Leex' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Hire Date/)).toHaveAccessibleDescription(/cannot be in the future/)
    );
    expect(screen.getByLabelText(/^Phone/, { selector: '#member-phone' })).toHaveAccessibleDescription(
      /10-digit phone number/
    );
    expect(screen.getByText('The rest of the member information was saved.')).toBeInTheDocument();
  });

  it("puts a refused contact email on that contact's Email field", async () => {
    mockUpdateUserProfile.mockRejectedValueOnce({
      response: {
        status: 422,
        data: { detail: [{ field: 'emergency_contacts.0.email', message: 'value is not a valid email address' }] },
      },
    });
    const user = userEvent.setup();
    await renderPage();

    const email = screen.getByLabelText(/^Email$/);
    await user.type(email, 'pat-at-home');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(screen.getByLabelText(/^Email$/)).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByLabelText(/^Email$/)).toHaveAccessibleDescription('value is not a valid email address');
  });

  // A field on a closed tab cannot take focus, so the tab it is on opens first.
  it('opens the tab of a refused field and puts focus on it', async () => {
    mockUpdateUserProfile.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'phone', message: 'Enter a 10-digit phone number.' }] } },
    });
    const user = userEvent.setup();
    await renderPage('Contact');

    await user.type(screen.getByLabelText(/^Phone/, { selector: '#member-phone' }), '9');
    await openTab('Personal');
    await user.type(screen.getByLabelText(/^Middle Name/), 'x');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(screen.getByRole('tab', { name: 'Contact' })).toHaveAttribute('aria-selected', 'true'));
    await waitFor(() => expect(screen.getByLabelText(/^Phone/, { selector: '#member-phone' })).toHaveFocus());
  });

  it('lets a clean page be left with Cancel', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockNavigate).toHaveBeenCalledWith('/members/admin');
  });

  it('asks before discarding, and puts back what was last saved', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.type(screen.getByLabelText(/^Middle Name/), 'x');

    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText(/^Middle Name/)).toHaveValue('Leex');

    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(screen.getByLabelText(/^Middle Name/)).toHaveValue('Lee'));
    expect(screen.getByText('No unsaved changes.')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('asks before View History leaves a changed page', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.type(screen.getByLabelText(/^Middle Name/), 'x');

    await user.click(screen.getByRole('link', { name: 'View History' }));
    await user.click(await screen.findByRole('button', { name: 'Stay here' }));
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Middle Name/)).toHaveValue('Leex');
  });
});
