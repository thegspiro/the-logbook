/**
 * What the admin edit page shares with the member's profile: account status,
 * organization email, notification preferences and the sections that save on
 * their own. A change in one of those must not throw away what is typed and
 * unsaved in the form.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetUserWithRoles = vi.fn();
const mockUpdateUserProfile = vi.fn();
const mockUpdateContactInfo = vi.fn();
const mockUpdateNotifications = vi.fn();
const mockGetUserConsents = vi.fn();
const mockChangeStatus = vi.fn();
const mockReactivate = vi.fn();
const mockUploadPhoto = vi.fn();
const mockSetExemption = vi.fn();
let permissions: string[] = [];

vi.mock('../services/api', () => ({
  userService: {
    getUserWithRoles: (...args: unknown[]) => mockGetUserWithRoles(...args) as unknown,
    updateUserProfile: (...args: unknown[]) => mockUpdateUserProfile(...args) as unknown,
    updateContactInfo: (...args: unknown[]) => mockUpdateContactInfo(...args) as unknown,
    updateNotificationPreferences: (...args: unknown[]) => mockUpdateNotifications(...args) as unknown,
    getUserConsents: (...args: unknown[]) => mockGetUserConsents(...args) as unknown,
    uploadPhoto: (...args: unknown[]) => mockUploadPhoto(...args) as unknown,
    setComplianceExemption: (...args: unknown[]) => mockSetExemption(...args) as unknown,
  },
  memberStatusService: {
    getTierNames: () => Promise.resolve([]),
    getStatusChange: () =>
      Promise.resolve({ user_id: 'u1', status: 'active', status_changed_at: null, status_change_reason: null }),
    getServiceHistory: () => Promise.resolve({ periods: [], credited_days: 0 }),
    changeStatus: (...args: unknown[]) => mockChangeStatus(...args) as unknown,
    reactivateMember: (...args: unknown[]) => mockReactivate(...args) as unknown,
  },
  locationsService: { getLocations: () => Promise.resolve([]) },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: () => ({
    user: { id: 'officer' },
    checkPermission: (permission: string) => permissions.includes(permission),
  }),
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../components/member-profile/ClearanceSection', () => ({
  ClearanceSection: ({ isSelf }: { isSelf: boolean }) => <div>{isSelf ? 'Own clearance' : 'Clearance'}</div>,
}));
vi.mock('../components/member-profile/ServiceHistorySection', () => ({
  ServiceHistorySection: ({ onSaved, canEdit }: { onSaved: () => void; canEdit: boolean }) => (
    <button type="button" onClick={onSaved}>
      {canEdit ? 'Save service history' : 'Service history'}
    </button>
  ),
}));
vi.mock('../components/member-profile/SupervisorSection', () => ({
  SupervisorSection: ({ canEdit }: { canEdit: boolean }) => <div>{canEdit ? 'Edit supervisor' : 'Supervisor'}</div>,
}));
vi.mock('../components/member-profile/QualificationsSection', () => ({
  QualificationsSection: () => <div>Qualifications</div>,
}));
vi.mock('../components/member-profile/VotingEligibilitySection', () => ({
  VotingEligibilitySection: ({ refreshKey }: { refreshKey?: string }) => (
    <div data-testid="voting-key" data-key={refreshKey}>
      Voting eligibility
    </div>
  ),
}));
vi.mock('../components/member-profile/PropertyReturnPreview', () => ({ PropertyReturnPreview: () => null }));
vi.mock('../modules/membership/components/MemberIdCardsPanel', () => ({
  MemberIdCardsPanel: () => <div>ID cards</div>,
}));
vi.mock('../modules/membership/hooks/useMemberGoogleAccount', () => ({
  useMemberGoogleAccount: () => ({ account: null, setAccount: vi.fn(), reload: vi.fn() }),
}));
let electionsOn = true;
vi.mock('../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ isLoading: false, isModuleOn: () => electionsOn, enabledModules: null }),
}));
vi.mock('../hooks/useConnectedIntegrations', () => ({
  useConnectedIntegrations: () => ({ isConnected: () => true, loading: false }),
}));
vi.mock('../hooks/useRejoinServiceOptions', () => ({
  useRejoinServiceOptions: () => ({ loading: false, hasInvalidDates: false, options: {} }),
}));
vi.mock('../components/RejoinServiceFields', () => ({ RejoinServiceFields: () => null }));
vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({ rankOptions: [], ranks: [], loading: false, refetch: vi.fn(), formatRank: (r: string) => r }),
}));

vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return { ...actual, useParams: () => ({ userId: 'u1' }) };
});

import { renderWithRouter } from '../test/utils';
import { MemberAdminEditPage } from './MemberAdminEditPage';

const member = {
  id: 'u1',
  username: 'dreyes',
  status: 'active',
  email: 'dreyes@dept.test',
  first_name: 'Dana',
  last_name: 'Reyes',
  roles: [],
  hire_date: '2015-03-01',
  member_class: 'operational',
  member_status: 'regular',
  emergency_contacts: [],
  notification_preferences: {
    email_notifications: true,
    sms_notifications: true,
    event_reminders: false,
    training_reminders: true,
  },
};

const openTab = (name: string) => userEvent.click(screen.getByRole('tab', { name }));
const renderPage = async () => {
  window.history.replaceState({}, '', '/');
  renderWithRouter(<MemberAdminEditPage />);
  await screen.findByDisplayValue('Dana');
};
const save = () => userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
const emailBox = () => screen.getByLabelText(/^Organization Email/);

describe('MemberAdminEditPage › what the profile can also edit', () => {
  beforeEach(() => {
    permissions = ['members.manage'];
    electionsOn = true;
    for (const mock of [
      mockGetUserWithRoles,
      mockUpdateUserProfile,
      mockUpdateContactInfo,
      mockUpdateNotifications,
      mockGetUserConsents,
      mockChangeStatus,
      mockReactivate,
      mockUploadPhoto,
      mockSetExemption,
    ]) {
      mock.mockReset();
    }
    mockGetUserWithRoles.mockResolvedValue(member);
    mockUpdateUserProfile.mockResolvedValue({});
    mockUpdateContactInfo.mockResolvedValue({});
    mockUpdateNotifications.mockResolvedValue(undefined);
    mockGetUserConsents.mockResolvedValue([{ consent_type: 'sms_notifications', granted: true }]);
    mockChangeStatus.mockResolvedValue({ user_id: 'u1', previous_status: 'active', new_status: 'suspended' });
    mockReactivate.mockResolvedValue({ user_id: 'u1', new_status: 'active' });
  });

  it('changes the status and keeps what was typed but not saved', async () => {
    await renderPage();
    await userEvent.type(screen.getByLabelText(/^Phone/), '703-555-0199');

    await userEvent.click(screen.getByRole('button', { name: 'Change status, currently Active' }));
    const dialog = screen.getByRole('dialog', { name: 'Change Member Status' });
    await userEvent.selectOptions(within(dialog).getByRole('combobox'), 'suspended');
    mockGetUserWithRoles.mockResolvedValue({ ...member, status: 'suspended' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update Status' }));

    expect(await screen.findByRole('button', { name: 'Change status, currently Suspended' })).toBeInTheDocument();
    expect(mockChangeStatus).toHaveBeenCalledWith('u1', { new_status: 'suspended', reason: undefined });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Phone/)).toHaveValue('703-555-0199');
  });

  it('reactivates an archived member, and does not follow it with the change dialog', async () => {
    mockGetUserWithRoles.mockResolvedValue({ ...member, status: 'archived' });
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Reactivate member, currently Archived' }));

    mockGetUserWithRoles.mockResolvedValue(member);
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Reactivate/ }));

    expect(await screen.findByRole('button', { name: 'Change status, currently Active' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows a hire date moved by the service history, beside an unsaved edit', async () => {
    await renderPage();
    await openTab('Membership');
    await userEvent.type(screen.getByLabelText(/^Platoon/), 'B');
    mockGetUserWithRoles.mockResolvedValue({ ...member, hire_date: '2012-06-15' });

    await userEvent.click(screen.getByRole('button', { name: 'Save service history' }));

    await waitFor(() => expect(screen.getByLabelText(/^Hire Date/)).toHaveValue('2012-06-15'));
    expect(screen.getByLabelText(/^Platoon/)).toHaveValue('B');
    await save();
    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalledWith('u1', { platoon: 'B' }));
  });

  it('saves a changed organization email through the contact endpoint only', async () => {
    await renderPage();
    await userEvent.clear(emailBox());
    await userEvent.type(emailBox(), 'dana.reyes@dept.test');
    mockGetUserWithRoles.mockResolvedValue({ ...member, email: 'dana.reyes@dept.test' });
    await save();

    expect(await screen.findByText('Member information saved.')).toBeInTheDocument();
    expect(mockUpdateContactInfo.mock.calls).toEqual([['u1', { email: 'dana.reyes@dept.test' }]]);
    expect(mockUpdateUserProfile).not.toHaveBeenCalled();
  });

  it('flags a refused email, keeps it typed and saves the rest', async () => {
    mockUpdateContactInfo.mockRejectedValueOnce({
      response: { status: 400, data: { detail: 'Email is already in use' } },
    });
    await renderPage();
    await userEvent.type(screen.getByLabelText(/^Phone/), '703-555-0199');
    await userEvent.clear(emailBox());
    await userEvent.type(emailBox(), 'taken@dept.test');
    await save();

    expect(await screen.findByText(/Organization email was not saved/)).toBeInTheDocument();
    expect(emailBox()).toHaveValue('taken@dept.test');
    expect(emailBox()).toHaveAccessibleDescription(/Email is already in use/);
    expect(screen.getByText('The rest of the member information was saved.')).toBeInTheDocument();
    expect(mockUpdateUserProfile).toHaveBeenCalledWith('u1', { phone: '703-555-0199' });
  });

  it('does not send a blank email', async () => {
    await renderPage();
    await userEvent.clear(emailBox());
    await save();

    expect(await screen.findByText(/Organization email was not saved/)).toBeInTheDocument();
    expect(mockUpdateContactInfo).not.toHaveBeenCalled();
  });

  // The other choices belong to the member, who may have changed them since the
  // page loaded.
  it('sends only the notification choice that changed', async () => {
    await renderPage();
    await openTab('Contact');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Email notifications' }));
    await save();

    await waitFor(() => expect(mockUpdateNotifications).toHaveBeenCalledWith('u1', { email_notifications: false }));
    expect(mockUpdateContactInfo).not.toHaveBeenCalled();
  });

  it('still saves the notification choices when the compliance exemption is refused', async () => {
    mockSetExemption.mockRejectedValue({ response: { status: 400, data: { detail: 'Already exempt' } } });
    await renderPage();
    await openTab('Membership');
    await userEvent.click(screen.getByRole('checkbox', { name: /exempt from compliance/i }));
    await openTab('Contact');
    await userEvent.click(screen.getByRole('checkbox', { name: /email notifications/i }));
    await save();

    expect(await screen.findByText(/The compliance exemption was not changed: Already exempt/)).toBeInTheDocument();
    expect(mockUpdateNotifications).toHaveBeenCalledWith('u1', { email_notifications: false });
  });

  it('reads voting eligibility again after the service history is saved', async () => {
    permissions = ['members.manage', 'elections.manage'];
    await renderPage();
    await openTab('Membership');
    const before = screen.getByTestId('voting-key').dataset['key'];
    await userEvent.click(screen.getByRole('button', { name: 'Save service history' }));
    await waitFor(() => expect(screen.getByTestId('voting-key').dataset['key']).not.toBe(before));
  });

  it('reports failed notification choices beside a refused field, and claims nothing was saved', async () => {
    mockUpdateNotifications.mockRejectedValueOnce(new Error('Service unavailable'));
    await renderPage();
    await openTab('Contact');
    await userEvent.clear(emailBox());
    await userEvent.click(screen.getByRole('checkbox', { name: 'Email notifications' }));
    await save();

    const problem = await screen.findByText(/Organization email was not saved/);
    expect(problem).toHaveTextContent(/The notification preferences were not changed/);
    expect(screen.queryByText('The rest of the member information was saved.')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Email notifications' })).not.toBeChecked();
  });

  it('removing the photo does not save what is typed in the form', async () => {
    mockGetUserWithRoles.mockResolvedValue({ ...member, photo_url: '/photos/u1.png' });
    await renderPage();
    await userEvent.type(screen.getByLabelText(/^Phone/), '703-555-0199');
    await userEvent.click(screen.getByRole('button', { name: 'Remove photo' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(mockUpdateUserProfile).not.toHaveBeenCalled();
  });

  it('cannot turn texts on for a member with no consent on record', async () => {
    mockGetUserConsents.mockResolvedValue([]);
    await renderPage();

    await openTab('Contact');
    expect(await screen.findByText(/No text-message consent on record/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Urgent text messages/ })).toBeDisabled();
  });

  it('replaces the photo as soon as one is chosen', async () => {
    mockUploadPhoto.mockResolvedValue({ photo_url: '/photos/u1.png' });
    await renderPage();
    const file = new File(['x'], 'dana.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText('Photo file'), file);

    expect(await screen.findByRole('button', { name: 'Change photo' })).toBeInTheDocument();
    expect(mockUploadPhoto).toHaveBeenCalledWith('u1', file);
  });

  it('names the tabs with unsaved changes, and saves them all together', async () => {
    await renderPage();
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/^Middle Name/), 'Jo');
    await openTab('Contact');
    await userEvent.type(screen.getByLabelText(/^Phone/), '703-555-0199');

    expect(screen.getByText('Not saved yet: Personal, Contact.')).toBeInTheDocument();
    await save();
    await waitFor(() =>
      expect(mockUpdateUserProfile).toHaveBeenCalledWith('u1', { middle_name: 'Jo', phone: '703-555-0199' })
    );
  });

  it('opens the tab the address names, and the first one for a tab this officer is not shown', async () => {
    window.history.replaceState({}, '', '/?tab=account');
    const { unmount } = renderWithRouter(<MemberAdminEditPage />);
    expect(await screen.findByRole('tab', { name: 'Account' })).toHaveAttribute('aria-selected', 'true');
    unmount();

    window.history.replaceState({}, '', '/?tab=voting');
    renderWithRouter(<MemberAdminEditPage />);
    expect(await screen.findByRole('tab', { name: 'Personal' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('tab', { name: 'Voting' })).not.toBeInTheDocument();
  });

  it('shows the shared Save on a tab that saves on its own only for changes waiting elsewhere', async () => {
    await renderPage();
    await openTab('Staffing');
    expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument();

    await openTab('Personal');
    await userEvent.type(screen.getByLabelText(/^Middle Name/), 'Jo');
    await openTab('Staffing');
    expect(screen.getByText('Not saved yet: Personal.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
  });

  it('offers the sections each permission allows', async () => {
    await renderPage();
    expect(screen.getByText('Clearance')).not.toBeVisible();
    await openTab('Staffing');
    expect(screen.getByText('Clearance')).toBeVisible();
    expect(screen.getByText('Edit supervisor')).toBeInTheDocument();
    expect(screen.getByText('Qualifications')).toBeInTheDocument();
    expect(screen.queryByText('Voting eligibility')).not.toBeInTheDocument();
    expect(screen.queryByText('ID cards')).not.toBeInTheDocument();
  });

  it('adds voting eligibility and ID cards for the officers who may change them', async () => {
    permissions = ['members.manage', 'elections.manage', 'members.manage_id_cards'];
    await renderPage();
    expect(screen.getByText('Voting eligibility')).toBeInTheDocument();
    expect(screen.getByText('ID cards')).toBeInTheDocument();
  });

  it('leaves voting eligibility out when the Elections module is off', async () => {
    electionsOn = false;
    permissions = ['members.manage', 'elections.manage'];
    await renderPage();
    expect(screen.queryByText('Voting eligibility')).not.toBeInTheDocument();
  });
});
